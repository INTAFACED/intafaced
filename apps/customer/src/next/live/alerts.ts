/**
 * Price alerts. Our service keeps them and follows the price, also while no page is open, and it is the same list the rest of the app
 * shows. An order that waits is kept there too, but it is no alert: `waits` has those. Without an answer the list is read again before
 * anything is said about it.
 *
 * What somebody just asked for stands in the list at once, as `saving` or `leaving`, and never as one that watches: only our service's own answer makes
 * it that. One alert is changed by one question at a time, so that the last price somebody chose is the one that stays.
 *
 * Here stands what a first screen reads. What sends, changes, pauses and removes comes later (`alerts-change.ts`). A press before that is shown at once and
 * goes on by itself when the code is here.
 */
import { compare, dec, ratio, str, sub, ZERO } from '../../data/decimal';
import type { AlertWay } from '../../features/notifications/screen/alert-ways';
import { findDuplicate, settleUnknownCreate } from '../../features/notifications/screen/alerts-model';
import {
  canonicalPrice,
  directionOfCondition,
  type AlertCondition,
  type AlertIntent,
  type AlertList,
  type AlertQuota,
  type AlertTrigger,
  type PriceAlert,
} from '../../features/notifications/screen/notify-api';
import { channelState } from '../../features/notifications/screen/prefs';
import { readySubscribe, type DevicePermission } from '../../features/notifications/screen/push-device';
import { nearestStep } from '../../features/trade/screen/futures/ticket-size';
import { behindSince } from '../../features/trade/screen/perps/wait-rows';
import type { ApiClient } from '../../shared/api';
import type { Known, Live, Market, MarketId, Quote, Refused } from '../plug';
import type { Alert, AlertAsk, AlertLook, Alerts, Done, MarketsPart, Way } from '../plug/markets';
import { clock } from './orders/words';
import { lateCode, type LateCode } from './late-code';
import { live, map, type Answer, type Get, type Store } from './store';

export interface AlertsDeps {
  readonly api: () => ApiClient;
  readonly userId: Store<string | null>;
  /** Everything the service watches for this person, and whether it can read a price at all. */
  readonly kept: Store<Answer<AlertList>>;
  /** What rang, with the price it saw. Only asked for when something did. */
  readonly rang: Store<Answer<readonly AlertTrigger[]>>;
  readonly quota: Store<Answer<AlertQuota>>;
  readonly ways: Store<Answer<readonly AlertWay[]>>;
  /** The last list that came, also when it says what the one before said. It ends the doubt about what nobody answered. */
  readonly newest?: Live<AlertList | null>;
  /** Asks for the list, or for the ways out, again, now. */
  readonly again: (what: 'alerts' | 'ways') => void;
  readonly markets: Live<readonly Market[]>;
  readonly quote: (market: MarketId) => Live<Quote>;
  /** Whether this browser lets us show a message while the app is closed. */
  readonly permission: () => DevicePermission;
  /** The file with everything that changes an alert. */
  readonly code?: LateCode<ChangesCode>;
}
type ChangesCode = typeof import('./alerts-change');
type Changes = ReturnType<ChangesCode['createChanges']>;
export const changesCode = lateCode<ChangesCode>(async () => {
  const came = await import('./alerts-change');
  // What turns on alerts for this device comes right after it.
  readySubscribe();
  return came;
});

const DAY_MS = 86_400_000;
export const no = (what: string, words: string): Refused => ({ refused: `next.alert_${what}`, words });
export const valueOf = <T>(one: Known<T> | Answer<T>): T | null => ('value' in one ? one.value : null);

export const ONLY_PRICES = 'An alert listens to a price here, and to nothing else.';
export const SIGN_IN = no('sign_in', 'Sign in first. An alert is kept with your account.');
export const GONE = no('gone', 'That alert is gone.');
export const MANY = no('many', 'You have as many alerts as you may have. Remove one first.');
export const ONCE = no('once', 'An alert rings once here.');
export const OTHER = no('sign_in', 'Another account is open now. Look at this alert in the account it belongs to.');
export const FAILED = no('failed', 'That went wrong. Look at your alerts before you try again.');
const NOT_LOADED = no('not_loaded', 'A part of the app didn’t load, so nothing was changed. Try again.');

/** An order that waits, one on our own old markets and one that watches something else than a price aren't price alerts of a market here. */
export type Row = PriceAlert & { market: Extract<NonNullable<PriceAlert['market']>, { kind: 'venue' }> };
const isAlert = (row: PriceAlert): row is Row =>
  row.kind === 'price' && !row.wait && row.market?.kind === 'venue' && row.status !== 'cancelled';
export const alertsOf = (rows: readonly PriceAlert[]): Row[] => rows.filter(isAlert);

export const conditionOf = (row: Pick<PriceAlert, 'condition' | 'direction'>): AlertCondition =>
  row.condition ?? (row.direction === 'above' ? 'greater_than' : 'less_than');
export const conditionFor = (way: Alert['way'], again: boolean): AlertCondition =>
  again ? (way === 'up' ? 'crossing_up' : 'crossing_down') : way === 'up' ? 'greater_than' : 'less_than';
export const noteOf = (note: string | null | undefined): string | null => note?.trim() || null;

/** What somebody asked for and nobody has answered yet, and how it stands until then. `made`: the alert in a list, when it is one that is being made. */
export interface Open {
  readonly user: string;
  readonly row: Row;
  readonly state: 'saving' | 'leaving' | 'unsure';
  readonly made?: (rows: readonly PriceAlert[]) => PriceAlert | null;
}
/** What our service said about one alert, until a list comes that was asked for later. Null: it is gone. `over`: the list that was there then. */
export interface Said {
  readonly user: string;
  readonly row: PriceAlert | null;
  readonly over: AlertList | null;
}
export interface Mine {
  readonly open: ReadonlyMap<string, Open>;
  readonly said: ReadonlyMap<string, Said>;
}
export type Change = Partial<Omit<AlertAsk, 'market'>>;

/** What the file that comes later works with: the one list, and the questions it shares with the screens. */
export interface AlertBook extends Pick<AlertsDeps, 'api' | 'userId' | 'kept' | 'ways' | 'newest' | 'again'> {
  readonly ours: () => Mine;
  readonly put: (id: string, what: { open?: Open | null; said?: Said | null }) => void;
  readonly listNow: () => AlertList | null;
  readonly rowsNow: () => readonly PriceAlert[];
  readonly lookAt: (ask: AlertAsk, self?: string) => AlertLook & { readonly price: string | null };
  readonly allowed: (ask: Pick<AlertAsk, 'again' | 'until' | 'note'>) => string | null;
  readonly saved: (row: PriceAlert) => Alert | Refused;
  readonly waysOut: Live<readonly Way[]>;
}

const having = <T>(all: ReadonlyMap<string, T>, id: string, one: T | null): ReadonlyMap<string, T> => {
  const next = new Map(all);
  if (one === null) next.delete(id);
  else next.set(id, one);
  return next;
};

export function createAlerts({ api, userId, kept, rang, quota, ways, newest, again, markets, quote, code = changesCode }: AlertsDeps) {
  const peek: Get = (one) => one.read();

  let ours: Mine = { open: new Map(), said: new Map() };
  const hearing = new Set<() => void>();
  const own: Store<Mine> = {
    read: () => ours,
    watch(onChange) {
      const tell = () => onChange();
      hearing.add(tell);
      return () => void hearing.delete(tell);
    },
  };
  const listNow = () => valueOf(kept.read());
  function put(id: string, what: { open?: Open | null; said?: Said | null }) {
    ours = {
      open: what.open === undefined ? ours.open : having(ours.open, id, what.open),
      // One that a newer list has overtaken says nothing any more.
      said:
        what.said === undefined ? ours.said : having(new Map([...ours.said].filter(([, one]) => one.over === listNow())), id, what.said),
    };
    for (const tell of hearing) tell();
  }
  /** The list with what our service said since it was read. */
  function toldRows(get: Get): readonly PriceAlert[] {
    const all = valueOf(get(kept));
    const user = get(userId);
    const rows: PriceAlert[] = [...(all?.items ?? [])];
    for (const [id, one] of get(own).said) {
      if (one.user !== user || one.over !== all) continue;
      const at = rows.findIndex((row) => row.id === id);
      if (at >= 0) rows.splice(at, 1, ...(one.row ? [one.row] : []));
      else if (one.row) rows.push(one.row);
    }
    return rows;
  }

  /** The way it rings from here. One that rings whichever way the price crosses it follows the price of now. */
  function wayOf(get: Get, row: Row): Alert['way'] {
    const now = conditionOf(row) === 'crossing' ? valueOf(get(quote(row.market.symbol))) : null;
    if (now) return compare(dec(row.targetPrice) ?? ZERO, dec(now.mark) ?? ZERO) >= 0 ? 'up' : 'down';
    return row.direction === 'above' ? 'up' : 'down';
  }

  /** What keeps an alert that is on from ringing. */
  function blindBy(get: Get, row: Row, dark: boolean): string | null {
    if (valueOf(get(markets))?.some((one) => one.id === row.market.symbol) === false)
      return 'This market isn’t listed any more, so it can’t ring.';
    if (dark) return 'Nobody can read the price right now, so it can’t ring.';
    const since = behindSince(row, Date.now());
    return since && `Nobody has looked at the price since ${clock(since)}, so it can’t ring.`;
  }

  function shown(get: Get, row: Row, dark: boolean, open?: Open['state'], fresh = false): Alert {
    const blind = !open && row.status === 'active' ? blindBy(get, row, dark) : null;
    const state = {
      active: 'watching',
      fired: 'rang',
      stopped: row.stopReason === 'burst' ? 'stopped' : 'paused',
      expired: 'ended',
      cancelled: 'ended',
    } as const;
    const last = row.lastFiredAt ?? row.firedAt;
    const log = last === null ? null : get(rang);
    const ring = log && valueOf(log)?.find((one) => one.alertId === row.id);
    const doubt = open === 'unsure' ? 'No answer came, so nobody knows yet whether this was saved.' : open ? null : undefined;
    const why =
      doubt !== undefined
        ? doubt
        : (blind ??
          (row.stopReason === 'burst' && row.status === 'stopped' ? 'It rang too often in a short time, so it was paused.' : null) ??
          (row.extras?.length ? 'It rings only while its other price holds too.' : null) ??
          (last !== null && log && !ring && !('missing' in log && log.missing === 'loading')
            ? `It rang at ${clock(last)}. The price it saw isn’t kept any more.`
            : null));
    return {
      id: row.id,
      market: row.market.symbol,
      price: canonicalPrice(row.targetPrice),
      way: wayOf(get, row),
      note: noteOf(row.message) ?? noteOf(row.name),
      again: row.frequency === 'every_crossing',
      until: row.expiresAt ? Date.parse(row.expiresAt) : null,
      state: open ?? (blind ? 'blind' : state[row.status]),
      ...(fresh ? { fresh } : {}),
      why,
      rang: ring ? { at: Date.parse(ring.firedAt), price: ring.markPrice } : null,
    };
  }
  const isDark = (list: AlertList) => list.evaluation.markSource === 'dark';

  /** Every alert as it is shown: what our service said, and over it what it hasn't answered yet. */
  function standing(get: Get): { row: Row; state?: Open['state']; fresh?: true }[] {
    const user = get(userId);
    const rows = toldRows(get);
    const open = [...get(own).open].filter(([, one]) => one.user === user);
    // One that is being made can be in the list before its own answer is here.
    const early = new Set(open.flatMap(([, one]) => one.made?.(rows)?.id ?? []));
    const byId = new Map(open);
    return [
      ...open.flatMap(([, { row, state, made }]) => (made ? [{ row, state, fresh: true as const }] : [])),
      ...alertsOf(rows).flatMap((row) => {
        if (early.has(row.id)) return [];
        const one = byId.get(row.id);
        return [one ? { row: one.row, state: one.state } : { row }];
      }),
    ];
  }

  const list = live<Alerts>(
    (get) => get(userId) ?? 'visitor',
    (get) => {
      if (get(userId) === null) return { missing: 'unread', why: 'Sign in to see your alerts.' };
      const limits = valueOf(get(quota));
      return map(get(kept), (all) => ({
        list: standing(get)
          .sort((a, b) => Date.parse(b.row.createdAt) - Date.parse(a.row.createdAt))
          .map(({ row, state, fresh }) => shown(get, row, isDark(all), state, fresh)),
        watched: 'always',
        room: limits && limits.max !== null ? Math.max(0, limits.max - limits.used) : null,
      }));
    },
  );
  /** Without what nobody has answered: that is no alert yet. */
  const rowsNow = () => toldRows(peek);

  /** What our service allows. Its own answer decides: this only says it before somebody presses. */
  function allowed({ again: repeats, until, note }: Pick<AlertAsk, 'again' | 'until' | 'note'>): string | null {
    const limits = valueOf(quota.read())?.limits;
    if (until != null && until <= Date.now()) return 'Choose a day that is still ahead.';
    if (!limits) return null;
    if (repeats && !limits.frequencies.includes('every_crossing')) return ONCE.words;
    if (until != null && limits.expiryDays === null) return 'An alert has no last day here.';
    if (until != null && limits.expiryDays !== null && until > Date.now() + limits.expiryDays * DAY_MS)
      return `An alert is watched for ${limits.expiryDays} days at most.`;
    const text = noteOf(note);
    if (text && limits.textLength === null) return 'An alert has no note here.';
    if (text && limits.textLength !== null && text.length > limits.textLength) return `A note has at most ${limits.textLength} letters.`;
    return null;
  }

  type Look = AlertLook & { readonly price: string | null };
  /** `self`: the alert that gets this price, which doesn't stand in its own way. */
  function lookAt(ask: AlertAsk, self?: string): Look {
    const not = (problem: string): Look => ({ way: null, away: null, problem, price: null });
    if (ask.on) return not(ONLY_PRICES);
    const all = valueOf(markets.read());
    const market = all?.find((one) => one.id === ask.market);
    if (!market) return not(all ? 'Choose a market that is listed.' : 'The markets can’t be read right now.');
    const wanted = dec(ask.price);
    if (wanted === null || wanted <= ZERO) return not('Enter a price above zero.');
    const now = quote(ask.market).read();
    const mark = now.is === 'known' ? dec(now.value.mark) : null;
    if (mark === null || mark <= ZERO) return not('There is no fresh price, so nobody can say from which side it comes.');
    const price = nearestStep(str(wanted), market.priceStep(str(wanted)), 'near');
    const [at, gap] = [dec(price)!, sub(dec(price)!, mark)];
    if (at === mark) return not('The price is there now.');
    const way = gap > ZERO ? 'up' : 'down';
    const away = str(ratio(gap > ZERO ? gap : -gap, mark)!);
    const same = findDuplicate(
      rowsNow().filter((row) => row.id !== self),
      intentOf({ ...ask, price }, way),
    );
    const room = valueOf(list.read())?.room;
    const problem = allowed(ask) ?? (same ? 'You have this alert already.' : self === undefined && room === 0 ? MANY.words : null);
    return { way, away, problem, price };
  }
  function intentOf({ market, price, note, again: repeats = false, until }: AlertAsk, way: Alert['way']): AlertIntent {
    const text = noteOf(note);
    const condition = conditionFor(way, repeats);
    return {
      marketId: market,
      venue: true,
      direction: directionOfCondition(condition),
      condition,
      targetPrice: price,
      ...(text ? { message: text } : {}),
      ...(until != null ? { expiresAt: new Date(until).toISOString() } : {}),
      ...(repeats ? { frequency: 'every_crossing' as const } : {}),
    };
  }

  /** An alert as the service answered it, as a screen gets it. */
  function saved(row: PriceAlert): Alert | Refused {
    const now = valueOf(kept.read());
    return isAlert(row) ? shown(peek, row, now !== null && isDark(now)) : GONE;
  }

  // ---------------------------------------------------------------- what somebody asks for

  let changes: Changes | null = null;
  const here = (): Changes | null => (changes ??= code.now()?.createChanges(book) ?? null);
  /** What the code does, as soon as it is here. Whatever somebody asked for in an account they have left since is never sent for the one that is open now. */
  async function later<T>(user: string, go: (now: Changes) => Promise<T>, ready: () => void): Promise<T | Refused> {
    const came = await code.ask().then(
      () => true,
      () => false,
    );
    ready();
    return !came ? NOT_LOADED : userId.read() !== user ? OTHER : go(here()!);
  }
  /** What waits for the code, by its alert: how it stands in the list meanwhile, and the last press. That press once more is the same one. */
  const held = new Map<string, { readonly what: string; readonly answer: Promise<unknown> }>();
  const heldOpen = new WeakSet<Open>();
  function act<T>(id: string, what: readonly unknown[], stands: (row: Row) => Partial<Open>, go: (now: Changes) => Promise<T>) {
    const now = here();
    if (now) return go(now);
    const user = userId.read();
    if (user === null) return Promise.resolve(SIGN_IN);
    const [key, name] = [JSON.stringify([user, id]), JSON.stringify(what)];
    const last = held.get(key);
    if (last?.what === name) return last.answer as Promise<T | Refused>;
    const open = ours.open.get(id);
    const row = open?.user === user ? open.row : alertsOf(rowsNow()).find((one) => one.id === id);
    if (row && !open?.made) {
      const until: Open = { user, row, state: 'saving', ...stands(row) };
      heldOpen.add(until);
      put(id, { open: until });
    }
    const answer = later(user, go, () => {
      held.delete(key);
      const still = ours.open.get(id);
      if (still && heldOpen.has(still)) put(id, { open: null });
    });
    held.set(key, { what: name, answer });
    return answer;
  }
  /** The row with its other price, until the code says the rest. One that can't be is refused by the code, in a moment. */
  function moved(row: Row, { price }: Change): Partial<Open> {
    const at = price === undefined ? null : lookAt({ market: row.market.symbol, price }, row.id);
    return at?.price && at.way ? { row: { ...row, targetPrice: at.price, direction: at.way === 'up' ? 'above' : 'below' } } : {};
  }

  let made = 0;
  const making = new Map<string, Promise<Alert | Refused>>();
  async function make(asked: AlertAsk): Promise<Alert | Refused> {
    const user = userId.read();
    if (user === null) return SIGN_IN;
    const { way, price, problem } = lookAt(asked);
    if (problem !== null || way === null || price === null) return no('not_possible', problem ?? 'That can’t be watched.');
    const intent = intentOf({ ...asked, price }, way);
    // Two presses are one alert.
    const name = JSON.stringify([user, intent]);
    const now = making.get(name);
    if (now) return now;
    const going = makeOne(user, intent).finally(() => making.delete(name));
    making.set(name, going);
    return going;
  }
  function makeOne(user: string, intent: AlertIntent): Promise<Alert | Refused> {
    const before = new Set(rowsNow().map((row) => row.id));
    const id = `saving:${(made += 1)}`;
    const open = {
      user,
      row: rowOf(id, user, intent),
      state: 'saving',
      made: (rows: readonly PriceAlert[]) => settleUnknownCreate(before, intent, rows),
    } as const;
    put(id, { open });
    const now = here();
    if (now) return now.send(id, open, intent);
    let sends = false;
    return later(
      user,
      (then) => {
        sends = true;
        return then.send(id, open, intent);
      },
      () => undefined,
    ).finally(() => {
      if (!sends) put(id, { open: null });
    });
  }
  /** One that is being made, as a row of the list. */
  const rowOf = (id: string, user: string, intent: AlertIntent): Row => ({
    id,
    userId: user,
    marketId: intent.marketId,
    market: { kind: 'venue', symbol: intent.marketId },
    kind: 'price',
    direction: intent.direction,
    condition: intent.condition,
    targetPrice: intent.targetPrice,
    status: 'active',
    firedAt: null,
    createdAt: new Date().toISOString(),
    message: intent.message ?? null,
    expiresAt: intent.expiresAt ?? null,
    frequency: intent.frequency ?? 'once',
  });

  // ---------------------------------------------------------------- how it reaches a person

  const HERE: Way = { id: 'here', state: 'on', words: 'In the app, on every page.' };
  function stateOf({ channel, facts, wanted }: AlertWay): Way | null {
    // Push carries only urgent closed-app trade warnings, never price alerts.
    if (channel === 'sms' || channel === 'push') return null;
    const is = (state: Way['state'], words: string): Way => ({ id: channel, state, words });
    const now = channelState(channel, facts);
    if (now === 'platformOff') return is('down', 'We can’t send mail right now.');
    if (now === 'noTarget' || now === 'unverified') return is('ask', 'Confirm your email address in your settings first.');
    return now === 'on' && wanted ? is('on', 'By mail.') : is('off', 'Not by mail.');
  }
  const waysOut = live<readonly Way[]>(
    (get) => get(userId) ?? 'visitor',
    (get) =>
      get(userId) === null
        ? { missing: 'unread', why: 'Sign in to see how an alert reaches you.' }
        : map(get(ways), (all) => [HERE, ...all.flatMap((one) => stateOf(one) ?? [])]),
  );

  const book: AlertBook = {
    api,
    userId,
    kept,
    ways,
    newest,
    again,
    ours: () => ours,
    put,
    listNow,
    rowsNow,
    lookAt,
    allowed,
    saved,
    waysOut,
  };
  const alerts: MarketsPart['alerts'] = {
    read: list.read,
    watch(onChange) {
      code.atRest();
      return list.watch(onChange);
    },
    look(ask) {
      const { way, away, problem } = lookAt(ask);
      return { way, away, problem };
    },
    make: (ask) => make(structuredClone(ask)).catch(() => FAILED),
    change(id, asked) {
      const what = structuredClone(asked);
      return act(
        id,
        ['change', what],
        (row) => moved(row, what),
        (now) => now.change(id, what),
      ).catch(() => FAILED);
    },
    pause: (id, paused) =>
      act(
        id,
        ['pause', paused],
        () => ({}),
        (now) => now.pause(id, paused),
      ).catch(() => FAILED),
    remove: (id) =>
      act(
        id,
        ['remove'],
        () => ({ state: 'leaving' }),
        (now) => now.remove(id),
      ).catch(() => FAILED),
    ways: waysOut,
    turn: (way, on) =>
      act(
        `way:${way}`,
        ['turn', on],
        () => ({}),
        (now) => now.turn(way, on),
      ).catch(() => FAILED),
  };
  return alerts;
}
